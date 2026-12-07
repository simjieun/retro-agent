import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildContext, fortyEmptySections, fortyPath } from '../src/vault/context.js';
import { ownSectionBody } from '../src/vault/markdown.js';
import { parsePeriod } from '../src/period.js';

const B = '1987-03-14'; // 가상의 생년월일 (RETRO_BIRTHDAY)
const FORTY_PATH = fortyPath(B);

const V = join(import.meta.dirname, 'fixtures/vault');

test('week context', () => {
  const c = buildContext(V, parsePeriod('이번 주', '2026-12-13', B), '2026-12-13', B);
  expect(c).toMatchObject({ draftTool: 'weekly', targetPath: 'Calendar/Days/2026-12-11.md', previousPromise: 'ABC-123 마무리' });
  expect(c.sources.some(s => s.path.endsWith('#2026-12-08'))).toBe(true);
});
test('life uses forty note while it has empty sections', () => {
  const c = buildContext(V, parsePeriod('인생', '2026-12-13', B), '2026-12-13', B);
  expect(c).toMatchObject({ draftTool: 'forty', targetPath: FORTY_PATH });
  expect(c.emptySections).toContain('## [[♳ Fitness]]');
  expect(c.emptySections).not.toContain('## [[♳ Family]]');
});
test('birthday target', () => expect(buildContext(V, parsePeriod('생일 회고', '2028-03-15', B), '2028-03-15', B).targetPath).toBe('Calendar/Records/2028-03-14 마흔하나 회고.md'));

test('fortyEmptySections uses own-body scope', () => {
  const md = readFileSync(join(V, FORTY_PATH), 'utf8');
  const e = fortyEmptySections(md);
  for (const h of ['## [[♳ Fitness]]', '# 30대에 내린 선택 중', '# 50살의 나 (미래 노트)', '# 마흔의 첫 해, 딱 3가지']) expect(e).toContain(h);
  for (const h of ['## [[♳ Family]]', '# 40년을 6F로 돌아보기']) expect(e).not.toContain(h);
});
test('ownSectionBody stops at any heading', () => {
  const md = '# A\nintro\n## B\n- x\n# C\n';
  expect(ownSectionBody(md, '# A')).toBe('intro');
  expect(ownSectionBody(md, '## B')).toBe('- x');
  expect(ownSectionBody(md, '# Z')).toBeUndefined();
});
test('month uses previous month record', () => {
  const c = buildContext(V, parsePeriod('11월', '2026-12-13', B), '2026-12-13', B);
  expect(c).toMatchObject({ draftTool: 'document', targetPath: 'Calendar/Records/2026-11-30 2026년 11월 회고.md' });
  expect(c.sources.some(s => s.path === 'Calendar/Records/2026-10-31 2026년 10월 회고.md')).toBe(true);
});
test('quarter/year targets and sources', () => {
  const q = buildContext(V, parsePeriod('2027년 1분기', '2027-12-13', B), '2027-12-13', B);
  expect(q.targetPath).toBe('Calendar/Records/2027-03-31 2027년 1분기 회고.md');
  expect(q.sources.some(s => s.path.endsWith('마흔 회고.md'))).toBe(true);
  const y = buildContext(V, parsePeriod('2026년', '2026-12-13', B), '2026-12-13', B);
  expect(y.targetPath).toBe('Calendar/Records/2026-12-31 2026년 회고.md');
  expect(y.sources.map(s => s.path)).toEqual(expect.arrayContaining(['Calendar/Days/2026-12-04.md', 'Calendar/Days/2026-12-11.md', 'Calendar/Days/2026-W17.md', 'Efforts/On/2027 연간 목표.md']));
  expect(y.sources.map(s => s.path)).not.toContain('Calendar/Days/2026-12-10.md');
});
test('birthday falls back to forty note', () => {
  const c = buildContext(V, parsePeriod('생일 회고', '2028-03-15', B), '2028-03-15', B);
  expect(c.sources.map(s => s.path)).toContain(FORTY_PATH);
});

// 쓰기 규칙(write.ts)과 같은 판정: 들여쓴 자식이 달린 템플릿 줄이 있으면 손글씨 섹션 → 제안하지 않는다.
test('fortyEmptySections skips sections whose empty lines have hand-written children', () => {
  const md = readFileSync(join(V, FORTY_PATH), 'utf8');
  const fitHead = '## [[♳ Fitness]]\n> 잠자는 것: [[아침 기상 루틴]] · 진행 중: [[주말 등산]]\n';
  const allChildren = md.replace(`${fitHead}- 감사한 것: \n- 아쉬운 것: \n- 배운 것: \n`,
    `${fitHead}- 감사한 것: \n\t- 손글씨 1\n- 아쉬운 것: \n  손 이어쓰기\n- 배운 것: \n\t- 손글씨 3\n`);
  const oneChild = md.replace(`${fitHead}- 감사한 것: \n`, `${fitHead}- 감사한 것: \n\t- 손글씨\n`);
  expect(allChildren).not.toBe(md);
  expect(oneChild).not.toBe(md);
  for (const m of [allChildren, oneChild]) {
    const e = fortyEmptySections(m);
    expect(e).not.toContain('## [[♳ Fitness]]');
    expect(e).toContain('## [[♳ Friends]]');
  }
});

test('C1 birthday whose record would be the forty note uses the forty flow', () => {
  const c = buildContext(V, parsePeriod('생일 회고', '2027-12-07', B), '2027-12-07', B);
  expect(c).toMatchObject({ draftTool: 'forty', targetPath: FORTY_PATH });
  expect(c.emptySections).toContain('## [[♳ Fitness]]');
  expect(c.emptySections).not.toContain('## [[♳ Family]]');
});

test('fortyPath is the 40th birthday record', () => expect(fortyPath('1990-01-02')).toBe('Calendar/Records/2030-01-02 마흔 회고.md'));
