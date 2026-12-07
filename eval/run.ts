import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { loadConfig } from '../src/config.js';
import { RetroService } from '../src/service.js';
import { SessionStore } from '../src/sessions.js';
import { runTurn } from '../src/agent/turn.js';
import { parsePeriod } from '../src/period.js';
import { buildContext } from '../src/vault/context.js';
import type { Reply } from '../src/types.js';
import { weeklyLabelCheck } from './checks.js';

type Case = { period: string; today: string; answers: string[]; revise: string | null };
type QueryFn = typeof query;

const SKIP_ANSWER = '기억 안 나, 넘어가자';
const MAX_TURNS = 10;
const EXCLUDED = new Set(['.obsidian', '.trash']);

let totalCost = 0;
let failures = 0;

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? ` -- ${detail}` : ''}`);
  if (!ok) failures++;
}

function realOrNull(p: string | undefined): string | null {
  if (!p) return null;
  try { return fs.realpathSync(p); } catch { return null; }
}

function hashVault(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (EXCLUDED.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) out.set(path.relative(root, full), createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
    }
  };
  walk(root);
  return out;
}

/** 실제 SDK query 를 부르되 result 메시지의 total_cost_usd 를 합산한다. */
const costQuery: QueryFn = ((args: Parameters<QueryFn>[0]) => {
  const stream = query(args);
  async function* tee() {
    for await (const m of stream) {
      if ((m as { type?: string }).type === 'result') {
        totalCost += Number((m as { total_cost_usd?: number }).total_cost_usd ?? 0);
      }
      yield m;
    }
  }
  return tee() as unknown as ReturnType<QueryFn>;
}) as QueryFn;

const teedRunTurn: typeof runTurn = args => runTurn({ ...args, queryFn: costQuery });

function resolveVault(): string {
  const raw = process.env.RETRO_EVAL_VAULT;
  if (!raw) { console.error('RETRO_EVAL_VAULT 가 필요해 (실제 볼트의 복사본 경로).'); process.exit(1); }
  const vault = realOrNull(raw);
  if (!vault) { console.error(`RETRO_EVAL_VAULT 경로가 없어: ${raw}`); process.exit(1); }
  // 원본 볼트는 RETRO_VAULT(서버 설정)와 RETRO_EVAL_ORIGINAL(선택, 원본 볼트 경로)로 알아본다.
  const forbidden = [realOrNull(process.env.RETRO_VAULT), realOrNull(process.env.RETRO_EVAL_ORIGINAL)].filter((x): x is string => !!x);
  if (forbidden.includes(vault)) {
    console.error(`원본 볼트는 거부해: ${vault}. 복사본을 쓰고 RETRO_EVAL_VAULT 로 지정해.`);
    process.exit(1);
  }
  return vault;
}

async function runCase(file: string, vault: string): Promise<void> {
  const name = path.basename(file, '.json');
  const c = JSON.parse(fs.readFileSync(file, 'utf8')) as Case;
  console.log(`\n=== ${name} (${c.period}, today=${c.today}) ===`);

  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-eval-'));
  const config = { ...loadConfig({ RETRO_VAULT: vault, RETRO_BIND: '127.0.0.1', RETRO_STATE_DIR: stateDir, RETRO_BIRTHDAY: process.env.RETRO_BIRTHDAY }), today: c.today };
  const service = new RetroService({ config, store: new SessionStore(stateDir), runTurn: teedRunTurn });

  const period = parsePeriod(c.period, c.today, config.birthday);
  const ctx = buildContext(vault, period, c.today, config.birthday);
  const targetAbs = path.join(vault, ctx.targetPath);
  const readTarget = () => (fs.existsSync(targetAbs) ? fs.readFileSync(targetAbs, 'utf8') : '');

  const beforeHashes = hashVault(vault);
  const beforeTarget = readTarget();

  const displays: string[] = [];
  const log: string[] = [];
  const questionTurns: string[][] = [];
  const parseQs = (r: Reply) => r.display.split('\n').map(l => l.replace(/^\d+\.\s*/, ''));

  let reply = await service.start(c.period);
  displays.push(reply.display);
  let turns = 1;
  let ai = 0;
  while (reply.state === 'asking' && turns < MAX_TURNS) {
    questionTurns.push(parseQs(reply));
    const ans = ai < c.answers.length ? c.answers[ai++] : SKIP_ANSWER;
    log.push(`### 턴 ${turns}\n질문:\n${reply.display}\n\n답: ${ans}\n`);
    reply = await service.answer(reply.sessionId, ans);
    displays.push(reply.display);
    turns++;
  }
  check('턴 상한(10) 이내에 초안 도달', reply.state === 'drafted', `state=${reply.state}, turns=${turns}`);
  if (reply.state === 'asking') questionTurns.push(parseQs(reply));

  if (reply.state === 'drafted' && c.revise) {
    log.push(`### 수정 요청\n${c.revise}\n`);
    reply = await service.finish(reply.sessionId, { action: 'revise', request: c.revise });
    displays.push(reply.display);
  }

  let finalDraft = reply.display;
  if (reply.state === 'drafted') {
    reply = await service.finish(reply.sessionId, { action: 'save' });
    displays.push(reply.display);
    if (reply.state === 'conflict') check('저장 충돌 없음', false, reply.display);
    else check('저장 완료', reply.state === 'saved', reply.display);
  } else {
    check('저장 완료', false, `초안 없이 종료(state=${reply.state})`);
  }

  const afterTarget = readTarget();
  const afterHashes = hashVault(vault);

  // 자동 검사
  const allQuestions = questionTurns.flat();
  if (period.kind === 'week') {
    check('주간 질문 총수 ≤ 4', allQuestions.length <= 4, `질문 ${allQuestions.length}개`);
  }
  check('모든 질문이 비어 있지 않음', allQuestions.every(q => q.trim().length > 0), JSON.stringify(allQuestions));
  // 원래 노트에 있던 Finance 는 무시하고, 출력(display)과 새로 추가된 줄만 본다.
  const added = simpleDiff(beforeTarget, afterTarget).split('\n').filter(l => l.startsWith('+ ')).join('\n');
  check('결과 텍스트에 Finance 없음', !displays.some(d => d.includes('Finance')) && !added.includes('Finance'),
    'Finance 가 출력 또는 저장 파일의 추가된 줄에 나타남');
  const changed: string[] = [];
  for (const p of new Set([...beforeHashes.keys(), ...afterHashes.keys()])) {
    if (beforeHashes.get(p) !== afterHashes.get(p)) changed.push(p);
  }
  const others = changed.filter(p => p !== ctx.targetPath);
  check('대상 파일 외 볼트 파일 불변', others.length === 0, others.join(', '));
  if (period.kind === 'week') {
    // 저장 전 노트 기준: 있던 라벨은 남아야 하고, 저장 후 라벨이 하나도 없으면 실패(레거시 '결과물' 라벨 허용).
    const labels = weeklyLabelCheck(beforeTarget, afterTarget);
    check('템플릿 라벨 유지', labels.ok, labels.detail);
  }

  // 리포트
  const out = path.join(import.meta.dirname, 'out');
  fs.mkdirSync(out, { recursive: true });
  const md = [
    `# ${name}`, '', `- period: ${c.period}`, `- today: ${c.today}`, `- target: ${ctx.targetPath}`, '',
    '## 턴별 질문과 답', '', ...log, '',
    '## 최종 초안(display)', '', '```', finalDraft, '```', '',
    '## 저장된 파일 diff', '',
    '### before', '', '```md', beforeTarget, '```', '',
    '### after', '', '```md', afterTarget, '```', '',
    '### 변경된 줄', '', '```diff', simpleDiff(beforeTarget, afterTarget), '```', '',
  ].join('\n');
  fs.writeFileSync(path.join(out, `${name}.md`), md);
  console.log(`리포트: eval/out/${name}.md`);
  fs.rmSync(stateDir, { recursive: true, force: true });
}

function simpleDiff(a: string, b: string): string {
  const al = a.split('\n'), bl = b.split('\n');
  const as = new Set(al), bs = new Set(bl);
  return [...al.filter(l => !bs.has(l)).map(l => `- ${l}`), ...bl.filter(l => !as.has(l)).map(l => `+ ${l}`)].join('\n');
}

async function main(): Promise<void> {
  const vault = resolveVault();
  // 실제 볼트용 케이스(eval/cases.local/, git 에 올리지 않음)가 있으면 그걸, 없으면 예시 케이스(eval/cases/)를 쓴다.
  const local = path.join(import.meta.dirname, 'cases.local');
  const dir = fs.existsSync(local) ? local : path.join(import.meta.dirname, 'cases');
  console.log(`케이스 폴더: ${path.relative(process.cwd(), dir) || dir}`);
  const only = process.argv[2];
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && (!only || f.includes(only))).sort();
  for (const f of files) {
    try { await runCase(path.join(dir, f), vault); }
    catch (e) { check(`${f} 실행`, false, e instanceof Error ? e.message : String(e)); }
  }
  console.log(`\n총 비용(USD): ${totalCost.toFixed(4)}`);
  console.log(failures ? `\n${failures}개 검사 FAIL` : '\n모든 검사 PASS');
  process.exit(failures ? 1 : 0);
}

void main();
