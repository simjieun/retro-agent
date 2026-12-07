import { test, expect, beforeEach, vi } from 'vitest';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RetroService, renderPreview } from '../src/service.js';
import { SessionStore } from '../src/sessions.js';
import type { Config } from '../src/config.js';
import type { Draft, WeeklyDraft } from '../src/types.js';
import { PeriodParseError } from '../src/period.js';

const B = '1987-03-14'; // 가상의 생년월일 (RETRO_BIRTHDAY)

const V = join(import.meta.dirname, 'fixtures/vault');
const TODAY = '2026-12-11';
const DAY = 'Calendar/Days/2026-12-11.md';
const weekly: WeeklyDraft = { kind: 'weekly', done: { Figurehead: ['사이드 프로젝트 저장소'] }, joy: '동생이랑 카페', regret: '', nextFocus: 'QA' };

let tmp: string, vault: string, store: SessionStore, svc: RetroService, fakeRun: ReturnType<typeof vi.fn>;
let queue: any[];
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'retro-svc-'));
  vault = join(tmp, 'vault');
  cpSync(V, vault, { recursive: true });
  store = new SessionStore(join(tmp, 'state'));
  queue = [];
  fakeRun = vi.fn(async () => ({ result: queue.shift(), agentSessionId: 'agent-1' }));
  const config: Config = { vaultPath: vault, stateDir: join(tmp, 'state'), model: 'm', bind: '127.0.0.1', port: 1, birthday: B, today: TODAY };
  svc = new RetroService({ config, store, runTurn: fakeRun as any });
  return () => rmSync(tmp, { recursive: true, force: true });
});
const asks = (...q: string[]) => queue.push({ type: 'questions', questions: q });
const drafts = (d: Draft = weekly) => queue.push({ type: 'draft', draft: d });

test('start resumes unfinished session for same period key', async () => {
  asks('이번 주 뭐 했어?');
  const a = await svc.start('이번 주');
  expect(a.state).toBe('asking');
  expect(a.display).toContain('1. 이번 주 뭐 했어?');
  const b = await svc.start('이번 주 회고');
  expect(b.sessionId).toBe(a.sessionId);
  expect(b.display).toContain('이번 주 뭐 했어?');
  expect(fakeRun).toHaveBeenCalledTimes(1);
});

test('start resume of drafted session shows preview', async () => {
  asks('q'); drafts();
  const a = await svc.start('이번 주');
  await svc.answer(a.sessionId, '답');
  const b = await svc.start('이번 주');
  expect(b.state).toBe('drafted');
  expect(b.display).toContain('동생이랑 카페');
  expect(fakeRun).toHaveBeenCalledTimes(2);
});

test('answer → draft → save writes vault', async () => {
  asks('q'); drafts();
  const a = await svc.start('이번 주');
  const d = await svc.answer(a.sessionId, '수영했어');
  expect(fakeRun.mock.calls[1][0].prompt).toBe('사용자 답:\n수영했어');
  expect(d.state).toBe('drafted');
  expect(d.display).toContain('이대로 저장할까? 고칠 점을 말해 줘.');
  const s = await svc.finish(a.sessionId, { action: 'save' });
  expect(s.state).toBe('saved');
  expect(s.display).toContain(DAY);
  expect(readFileSync(join(vault, DAY), 'utf8')).toContain('- **즐거웠던 순간:** 동생이랑 카페');
  expect(store.get(a.sessionId)!.status).toBe('saved');
  expect(store.findOpen(store.get(a.sessionId)!.periodKey)).toBeUndefined();
});

test('save before draft is rejected', async () => {
  asks('q');
  const a = await svc.start('이번 주');
  await expect(svc.finish(a.sessionId, { action: 'save' })).rejects.toThrow(/초안/);
});

test('unknown session id throws', async () => {
  await expect(svc.answer('00000000-0000-0000-0000-000000000000', 'x')).rejects.toThrow(/세션/);
});

test('PeriodParseError passes through', async () => {
  await expect(svc.start('아무말')).rejects.toBeInstanceOf(PeriodParseError);
});

test('revise runs turn with request and replaces draft', async () => {
  asks('q'); drafts();
  const a = await svc.start('이번 주');
  await svc.answer(a.sessionId, '답');
  drafts({ ...weekly, joy: '새 기쁨' });
  const r = await svc.finish(a.sessionId, { action: 'revise', request: '기쁨 바꿔줘' });
  expect(fakeRun.mock.calls[2][0].prompt).toBe('수정 요청:\n기쁨 바꿔줘');
  expect(r.state).toBe('drafted');
  expect(r.display).toContain('새 기쁨');
  expect((store.get(a.sessionId)!.draft as WeeklyDraft).joy).toBe('새 기쁨');
});

test('conflict surfaces fields', async () => {
  writeFileSync(join(vault, DAY), readFileSync(join(vault, DAY), 'utf8').replace('- **즐거웠던 순간:** ', '- **즐거웠던 순간:** 손으로 씀'));
  asks('q'); drafts();
  const a = await svc.start('이번 주');
  await svc.answer(a.sessionId, '답');
  const r = await svc.finish(a.sessionId, { action: 'save' });
  expect(r.state).toBe('conflict');
  expect(r.display).toContain('즐거웠던 순간');
  expect(r.display).toContain('overwrite: true');
  expect(store.get(a.sessionId)!.status).toBe('drafted');
  const r2 = await svc.finish(a.sessionId, { action: 'save', overwrite: true });
  expect(r2.state).toBe('saved');
});

test('unmatched is a conflict without overwrite hint, nothing saved', async () => {
  writeFileSync(join(vault, DAY), readFileSync(join(vault, DAY), 'utf8').replace(/- \*\*[^*]+:\*\* \n/g, '- 다른 형식 줄\n'));
  asks('q'); drafts();
  const a = await svc.start('이번 주');
  await svc.answer(a.sessionId, '답');
  const r = await svc.finish(a.sessionId, { action: 'save' });
  expect(r.state).toBe('conflict');
  expect(r.display).toContain('맞는 칸');
  expect(r.display).toContain('즐거웠던 순간');
  expect(r.display).not.toContain('joy');
  expect(r.display).toContain('저장하지 않았');
  expect(r.display).not.toContain('overwrite');
  expect(store.get(a.sessionId)!.status).toBe('drafted');
});

test('failed turn does not persist mutated session', async () => {
  asks('q');
  const a = await svc.start('이번 주');
  const before = structuredClone(store.get(a.sessionId)!);
  fakeRun.mockImplementationOnce(async ({ session }: any) => { session.questionsAsked += 2; session.agentSessionId = 'x'; throw new Error('boom'); });
  await expect(svc.answer(a.sessionId, '답')).rejects.toThrow('boom');
  expect(store.get(a.sessionId)).toEqual(before);
});

test('status summarizes open sessions', async () => {
  expect(svc.status()).toMatch(/없/);
  asks('q');
  const a = await svc.start('이번 주');
  const s = svc.status();
  expect(s).toContain(a.sessionId);
  expect(s).toContain('asking');
});

test('renderPreview weekly never shows Finance', () => {
  const p = renderPreview({ ...weekly, done: { Work: ['배포'], Family: ['여행'] } });
  expect(p).not.toMatch(/Finance/);
  expect(p.indexOf('Family')).toBeLessThan(p.indexOf('Work'));
  expect(p).not.toContain('Fun');
  for (const l of ['끝낸 것', '즐거웠던 순간', '이번 주 후회한 말', '다음 주 가장 중요한 것']) expect(p).toContain(l);
});

test('renderPreview document and forty', () => {
  expect(renderPreview({ kind: 'document', markdown: '## 본문', areas: [] })).toBe('## 본문');
  const f = renderPreview({ kind: 'forty', sections: [{ heading: '## 가족', body: '내용' }] });
  expect(f).toContain('## 가족');
  expect(f.indexOf('## 가족')).toBeLessThan(f.indexOf('내용'));
});

test('first turn failure leaves no open session', async () => {
  fakeRun.mockImplementationOnce(async () => { throw new Error('api down'); });
  await expect(svc.start('이번 주')).rejects.toThrow('api down');
  expect(store.listOpen()).toEqual([]);
  asks('다시 질문');
  const a = await svc.start('이번 주');
  expect(a.display).toContain('1. 다시 질문');
});

test('open session without questions or draft re-runs first turn', async () => {
  const s = store.create((await import('../src/period.js')).parsePeriod('이번 주', TODAY, B));
  asks('새 질문');
  const r = await svc.start('이번 주');
  expect(r.sessionId).toBe(s.id);
  expect(r.display).toContain('1. 새 질문');
  expect(fakeRun).toHaveBeenCalledTimes(1);
  expect(fakeRun.mock.calls[0][0].prompt).toContain('# 이번 회고');
});

test('save after revise returned questions is rejected, nothing written', async () => {
  asks('q'); drafts();
  const a = await svc.start('이번 주');
  await svc.answer(a.sessionId, '답');
  asks('더 물어볼게');
  const r = await svc.finish(a.sessionId, { action: 'revise', request: '바꿔' });
  expect(r.state).toBe('asking');
  const before = readFileSync(join(vault, DAY), 'utf8');
  await expect(svc.finish(a.sessionId, { action: 'save' })).rejects.toThrow(/초안/);
  expect(readFileSync(join(vault, DAY), 'utf8')).toBe(before);
});

// ── C1: 생일 회고가 손으로 쓴 마흔 회고를 덮어쓰지 않는다 ──
const FORTY = 'Calendar/Records/2027-03-14 마흔 회고.md';
const FILLED_FORTY = join(import.meta.dirname, 'fixtures/forty-filled.md');
const svcAt = (today: string) => new RetroService({
  config: { vaultPath: vault, stateDir: join(tmp, 'state'), model: 'm', bind: '127.0.0.1', port: 1, birthday: B, today },
  store, runTurn: fakeRun as any,
});

test('C1 birthday 마흔 with a fully filled forty note is refused, note byte-identical', async () => {
  writeFileSync(join(vault, FORTY), readFileSync(FILLED_FORTY, 'utf8'));
  const orig = readFileSync(join(vault, FORTY));
  await expect(svcAt('2027-12-07').start('생일 회고')).rejects.toThrow(/이미 다 채운 마흔 회고야/);
  expect(fakeRun).not.toHaveBeenCalled();
  expect(readFileSync(join(vault, FORTY)).equals(orig)).toBe(true);
});

test('C1 stale birthday session with a document draft + overwrite:true never touches the forty note', async () => {
  writeFileSync(join(vault, FORTY), readFileSync(FILLED_FORTY, 'utf8'));
  const orig = readFileSync(join(vault, FORTY));
  const s = store.create((await import('../src/period.js')).parsePeriod('생일 회고', '2027-12-07', B));
  s.status = 'drafted';
  s.draft = { kind: 'document', markdown: '# 생일 회고\n덮어쓰기 시도', areas: ['Family'] };
  store.save(s);
  const r = await svcAt('2027-12-07').finish(s.id, { action: 'save', overwrite: true });
  expect(r.state).toBe('conflict');
  expect(r.display).not.toContain('overwrite');
  expect(readFileSync(join(vault, FORTY)).equals(orig)).toBe(true);
  // 대상 흐름(forty)과 초안 종류(document)가 달라 낡은 초안은 버리고 다시 묻는 상태로 돌아간다.
  expect(store.get(s.id)!.status).toBe('asking');
  expect(store.get(s.id)!.draft).toBeUndefined();
});

test('C1 birthday 마흔 with empty forty sections routes to the forty flow and fills only empty slots', async () => {
  const orig = readFileSync(join(vault, FORTY), 'utf8');
  const svc2 = svcAt('2027-12-07');
  asks('q');
  const a = await svc2.start('생일 회고');
  const ctx = fakeRun.mock.calls[0][0].ctx;
  expect(ctx.draftTool).toBe('forty');
  expect(ctx.targetPath).toBe(FORTY);
  expect(ctx.emptySections).toContain('## [[♳ Fitness]]');
  expect(ctx.emptySections).not.toContain('## [[♳ Family]]');
  drafts({ kind: 'forty', sections: [{ heading: '## [[♳ Fitness]]', body: '- 감사한 것: 수영' }] });
  await svc2.answer(a.sessionId, '답');
  const r = await svc2.finish(a.sessionId, { action: 'save', overwrite: true });
  expect(r.state).toBe('saved');
  const md = readFileSync(join(vault, FORTY), 'utf8');
  expect(md).toContain('- 감사한 것: 수영');
  const { ownSectionBody } = await import('../src/vault/markdown.js');
  for (const h of ['# 마흔, 지금 여기', '## [[♳ Family]]', '## [[♳ Figurehead]] — 개발자로서의 나']) {
    expect(ownSectionBody(md, h)).toBe(ownSectionBody(orig, h));
  }
});

test('C1 hand-made Records note at a document target: conflict without overwrite hint, unchanged', async () => {
  const target = 'Calendar/Records/2026-11-30 2026년 11월 회고.md';
  writeFileSync(join(vault, target), '# 내가 쓴 11월\n- 손글씨\n');
  asks('q'); drafts({ kind: 'document', markdown: '# 11월', areas: [] });
  const svc2 = svcAt('2026-12-13');
  const a = await svc2.start('11월');
  await svc2.answer(a.sessionId, '답');
  for (const overwrite of [false, true]) {
    const r = await svc2.finish(a.sessionId, { action: 'save', overwrite });
    expect(r.state).toBe('conflict');
    expect(r.display).toContain('같은 이름의 노트가 이미 있어. 손으로 쓴 노트라 덮어쓰지 않아.');
    expect(r.display).not.toContain('overwrite');
  }
  expect(readFileSync(join(vault, target), 'utf8')).toBe('# 내가 쓴 11월\n- 손글씨\n');
});

test('C1 agent-created document: conflict keeps overwrite hint, overwrite:true replaces', async () => {
  const target = 'Calendar/Records/2026-11-30 2026년 11월 회고.md';
  writeFileSync(join(vault, target), '---\nup:\ncreated: 2026-12-01\nretro: true\n---\n\n# 옛 초안\n');
  asks('q'); drafts({ kind: 'document', markdown: '# 새 11월', areas: [] });
  const svc2 = svcAt('2026-12-13');
  const a = await svc2.start('11월');
  await svc2.answer(a.sessionId, '답');
  const r = await svc2.finish(a.sessionId, { action: 'save' });
  expect(r.state).toBe('conflict');
  expect(r.display).toContain('overwrite: true');
  const r2 = await svc2.finish(a.sessionId, { action: 'save', overwrite: true });
  expect(r2.state).toBe('saved');
  const md = readFileSync(join(vault, target), 'utf8');
  expect(md).toContain('# 새 11월');
  expect(md).not.toContain('옛 초안');
  expect(md).toContain('retro: true');
});

// ── I2: 오늘은 Asia/Seoul 기준 ──
test('I2 seoulToday uses Asia/Seoul, not the host timezone', async () => {
  const { seoulToday } = await import('../src/service.js');
  expect(seoulToday(new Date('2026-12-06T16:30:00Z'))).toBe('2026-12-07');
  expect(seoulToday(new Date('2026-12-06T14:59:59Z'))).toBe('2026-12-06');
});

test('I2 default today (no RETRO_TODAY) is the Seoul date', async () => {
  const tz = process.env.TZ;
  process.env.TZ = 'UTC'; // 호스트가 UTC 인 VPS 를 흉내 낸다
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-06T16:30:00Z')); // 서울 2026-12-07(월) 01:30, UTC 로는 12-06(일)
  try {
    const svc2 = new RetroService({
      config: { vaultPath: vault, stateDir: join(tmp, 'state'), model: 'm', bind: '127.0.0.1', port: 1, birthday: B },
      store, runTurn: fakeRun as any,
    });
    asks('q');
    await svc2.start('이번 주');
    expect(fakeRun.mock.calls[0][0].ctx.period.start).toBe('2026-12-07');
  } finally {
    vi.useRealTimers();
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});

// ── I3: 같은 세션/기간 호출은 줄을 세운다 ──
test('I3 concurrent answers on one session are applied in order, none lost', async () => {
  let n = 0;
  const seen: (string[] | undefined)[] = [];
  fakeRun.mockImplementation(async ({ session, prompt }: any) => {
    seen.push(session.lastQuestions);
    await new Promise(r => setTimeout(r, 20 - (n++ % 2) * 10));
    session.questionsAsked += 1;
    return { result: { type: 'questions', questions: [`after ${prompt}`] }, agentSessionId: 'agent-1' };
  });
  const a = await svc.start('이번 주');
  expect(store.get(a.sessionId)!.questionsAsked).toBe(1);
  const [r1, r2] = await Promise.all([svc.answer(a.sessionId, 'A'), svc.answer(a.sessionId, 'B')]);
  expect(fakeRun.mock.calls.map(c => c[0].prompt).slice(1)).toEqual(['사용자 답:\nA', '사용자 답:\nB']);
  // 두 번째 턴은 첫 번째 턴이 저장한 세션을 받는다
  expect(seen[2]).toEqual(['after 사용자 답:\nA']);
  expect(store.get(a.sessionId)!.questionsAsked).toBe(3);
  expect(r1.display).toContain('after 사용자 답:\nA');
  expect(r2.display).toContain('after 사용자 답:\nB');
});

test('I3 concurrent starts for the same period create one session and run one turn', async () => {
  fakeRun.mockImplementation(async () => {
    await new Promise(r => setTimeout(r, 20));
    return { result: { type: 'questions', questions: ['첫 질문'] }, agentSessionId: 'agent-1' };
  });
  const [a, b] = await Promise.all([svc.start('이번 주'), svc.start('이번 주 회고')]);
  expect(a.sessionId).toBe(b.sessionId);
  expect(fakeRun).toHaveBeenCalledTimes(1);
  expect(store.listOpen()).toHaveLength(1);
});

test('I3 a failed call does not block the next one on the same key', async () => {
  asks('q');
  const a = await svc.start('이번 주');
  fakeRun.mockImplementationOnce(async () => { throw new Error('boom'); });
  asks('q2');
  const [r1, r2] = await Promise.allSettled([svc.answer(a.sessionId, 'A'), svc.answer(a.sessionId, 'B')]);
  expect(r1.status).toBe('rejected');
  expect(r2.status).toBe('fulfilled');
});

// ── M1: 초안 미리보기에 저장 위치 ──
test('M1 drafted preview shows the save path (fresh and resumed)', async () => {
  asks('q'); drafts();
  const a = await svc.start('이번 주');
  const d = await svc.answer(a.sessionId, '답');
  expect(d.display).toContain(`저장 위치: ${DAY}`);
  expect((await svc.start('이번 주')).display).toContain(`저장 위치: ${DAY}`);
});

test('C1-residual life forty draft is not saved after the target switches to a hand-written 인생 회고', async () => {
  const svc2 = svcAt('2026-12-07');
  asks('q');
  const a = await svc2.start('인생 회고');
  expect(fakeRun.mock.calls[0][0].ctx.draftTool).toBe('forty');
  drafts({ kind: 'forty', sections: [{ heading: '## [[♳ Fitness]]', body: '- 감사한 것: AGENT' }] });
  await svc2.answer(a.sessionId, '답');
  // 저장 전에 마흔 노트를 손으로 다 채우고, 같은 날 인생 회고 노트를 손으로 만든다.
  writeFileSync(join(vault, FORTY), readFileSync(FILLED_FORTY, 'utf8'));
  const life = 'Calendar/Records/2026-12-07 인생 회고.md';
  writeFileSync(join(vault, life), '---\nup: []\n---\n\n## [[♳ Fitness]]\n> [!question] 손글씨\n> 내가 쓴 답\n- 아쉬운 것:\n- \n');
  const lifeOrig = readFileSync(join(vault, life));
  const fortyOrig = readFileSync(join(vault, FORTY));
  const r = await svc2.finish(a.sessionId, { action: 'save', overwrite: true });
  expect(r.state).toBe('conflict');
  expect(r.display).toMatch(/대상이 바뀌었/);
  expect(r.display).not.toContain('overwrite');
  expect(readFileSync(join(vault, life)).equals(lifeOrig)).toBe(true);
  expect(readFileSync(join(vault, FORTY)).equals(fortyOrig)).toBe(true);
  // 세션은 처음부터 다시 인터뷰하도록 초기화된다.
  const s = store.get(a.sessionId)!;
  expect(s.status).toBe('asking');
  expect(s.draft).toBeUndefined();
  expect(s.agentSessionId).toBeUndefined();
  asks('새 질문');
  const again = await svc2.start('인생 회고');
  expect(again.sessionId).toBe(a.sessionId);
  expect(fakeRun.mock.calls.at(-1)![0].ctx.draftTool).toBe('document');
});

test('C1-residual saveDraft refuses a forty draft aimed anywhere but the 마흔 note', async () => {
  const { saveDraft } = await import('../src/vault/write.js');
  const life = 'Calendar/Records/2026-12-07 인생 회고.md';
  writeFileSync(join(vault, life), '## [[♳ Fitness]]\n- 아쉬운 것:\n');
  const orig = readFileSync(join(vault, life));
  const ctx: any = { targetPath: life, draftTool: 'forty' };
  expect(() => saveDraft(vault, ctx, { kind: 'forty', sections: [{ heading: '## [[♳ Fitness]]', body: 'x' }] }, { today: '2026-12-07' }))
    .toThrow(/마흔 회고/);
  expect(readFileSync(join(vault, life)).equals(orig)).toBe(true);
});
