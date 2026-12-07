import { test, expect, beforeEach } from 'vitest';
import { cpSync, existsSync, linkSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveDraft, renderDailyFromTemplate } from '../src/vault/write.js';
import { buildContext, fortyPath } from '../src/vault/context.js';
import { extractSection, ownSectionBody, emptyOwnSections } from '../src/vault/markdown.js';
import { parsePeriod } from '../src/period.js';
import type { Area, FortyDraft, RetroContext, WeeklyDraft } from '../src/types.js';

const B = '1987-03-14'; // 가상의 생년월일 (RETRO_BIRTHDAY)
const FORTY_PATH = fortyPath(B);

const V = join(import.meta.dirname, 'fixtures/vault');
let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'retro-write-'));
  cpSync(V, tmp, { recursive: true });
  return () => rmSync(tmp, { recursive: true, force: true });
});
const read = (vault: string, p: string) => readFileSync(join(vault, p), 'utf8');
const write = (vault: string, p: string, s: string) => writeFileSync(join(vault, p), s);
const ctxFor = (date: string): RetroContext => buildContext(V, parsePeriod('이번 주', date, B), date, B);
const weekCtx = ctxFor('2026-12-11');
const SEC = '# 이번 주 돌아보기';
const weekly: WeeklyDraft = { kind: 'weekly', done: { Figurehead: ['사이드 프로젝트 저장소'], Fitness: ['수영 2회'] }, joy: '동생이랑 카페', regret: '', nextFocus: 'ABC-123 QA' };
const before = (md: string) => md.slice(0, md.indexOf(SEC));

test('writes weekly fields on new-format Friday', () => {
  const r = saveDraft(tmp, weekCtx, { kind: 'weekly', done: { Figurehead: ['사이드 프로젝트 저장소'], Fitness: ['수영 2회'] }, joy: '동생이랑 카페', regret: '', nextFocus: 'ABC-123 QA' }, { today: '2026-12-11' });
  expect(r).toEqual({ ok: true, path: 'Calendar/Days/2026-12-11.md' });
  if (!r.ok) return;
  const s = extractSection(read(tmp, r.path), SEC)!;
  expect(s).toContain('- **끝낸 것:**\n\t- Figurehead: 사이드 프로젝트 저장소\n\t- Fitness: 수영 2회');
  expect(s).toContain('- **즐거웠던 순간:** 동생이랑 카페');
  expect(s).toContain('- **다음 주 가장 중요한 것:** ABC-123 QA');
});

test('done follows AREAS order, joins items, skips empty areas', () => {
  saveDraft(tmp, weekCtx, { ...weekly, done: { Work: ['배포'], Family: ['여행', '외식'], Fun: [] } }, { today: '2026-12-11' });
  const s = extractSection(read(tmp, 'Calendar/Days/2026-12-11.md'), SEC)!;
  expect(s).toContain('- **끝낸 것:**\n\t- Family: 여행, 외식\n\t- Work: 배포\n- **즐거웠던 순간:**');
  expect(s).not.toContain('Fun:');
});

test('keeps everything outside the section', () => {
  const p = 'Calendar/Days/2026-12-11.md';
  const orig = read(tmp, p).replace('## 업무\n- [ ] \n', '## 업무\n<!-- jira:start -->\n- [ ] [ABC-1](https://example.atlassian.net/browse/ABC-1) A · 진행 중\n<!-- jira:end -->\n')
    + '\n# 메모 뒤\n- 손으로 쓴 것\n';
  write(tmp, p, orig);
  expect(saveDraft(tmp, weekCtx, weekly, { today: '2026-12-11' }).ok).toBe(true);
  const after = read(tmp, p);
  expect(before(after)).toBe(before(orig));
  expect(before(after)).toContain('<!-- jira:end -->');
  expect(after.endsWith('\n# 메모 뒤\n- 손으로 쓴 것\n')).toBe(true);
});

test('old five-label note keeps its labels', () => {
  const p = 'Calendar/Days/2026-12-04.md';
  const orig = read(tmp, p)
    .replace('- **끝낸 것:** 샘플 기능 초안 완료', '- **끝낸 것:** ')
    .replace('- **즐거웠던 순간:** 점심 산책', '- **즐거웠던 순간:** ')
    .replace('- **다음 주 가장 중요한 결과물:** ABC-123 마무리', '- **다음 주 가장 중요한 결과물:** ');
  write(tmp, p, orig);
  const r = saveDraft(tmp, ctxFor('2026-12-04'), { ...weekly, nextFocus: 'X', regret: '말 조심' }, { today: '2026-12-04' });
  expect(r).toEqual({ ok: true, path: p });
  const after = read(tmp, p);
  const s = extractSection(after, SEC)!;
  expect(s).toContain('- **다음 주 가장 중요한 결과물:** X');
  expect(s).toContain('- **그 일이 만든 변화:** 리뷰 속도가 빨라졌다');
  expect(s).toContain('- **다음 주에는 하지 않을 것:** 야근');
  expect(after).not.toContain('이번 주 후회한 말');
  expect(after).not.toContain('말 조심');
  expect(before(after)).toBe(before(orig));
});

test('returns conflict when a target field is already filled', () => {
  const p = 'Calendar/Days/2026-12-11.md';
  const orig = read(tmp, p).replace('- **즐거웠던 순간:** ', '- **즐거웠던 순간:** 손으로 쓴 기억');
  write(tmp, p, orig);
  expect(saveDraft(tmp, weekCtx, weekly, { today: '2026-12-11' })).toEqual({ ok: false, reason: 'filled', fields: ['즐거웠던 순간'] });
  expect(read(tmp, p)).toBe(orig);
  expect(saveDraft(tmp, weekCtx, weekly, { today: '2026-12-11', overwrite: true }).ok).toBe(true);
  expect(extractSection(read(tmp, p), SEC)).toContain('- **즐거웠던 순간:** 동생이랑 카페');
  expect(read(tmp, p)).not.toContain('손으로 쓴 기억');
});

test('indented children count as filled and are replaced on overwrite', () => {
  const p = 'Calendar/Days/2026-12-11.md';
  write(tmp, p, read(tmp, p).replace('- **끝낸 것:** \n', '- **끝낸 것:**\n\t- Fun: 옛 항목\n'));
  expect(saveDraft(tmp, weekCtx, weekly, { today: '2026-12-11' })).toEqual({ ok: false, reason: 'filled', fields: ['끝낸 것'] });
  saveDraft(tmp, weekCtx, weekly, { today: '2026-12-11', overwrite: true });
  const s = extractSection(read(tmp, p), SEC)!;
  expect(s).not.toContain('옛 항목');
  expect(s).toContain('- **끝낸 것:**\n\t- Figurehead: 사이드 프로젝트 저장소\n\t- Fitness: 수영 2회\n- **즐거웠던 순간:**');
});

test('empty draft values are not written and do not conflict', () => {
  const p = 'Calendar/Days/2026-12-11.md';
  write(tmp, p, read(tmp, p).replace('- **이번 주 후회한 말:** ', '- **이번 주 후회한 말:** 손으로 씀'));
  expect(saveDraft(tmp, weekCtx, weekly, { today: '2026-12-11' }).ok).toBe(true);
  expect(read(tmp, p)).toContain('- **이번 주 후회한 말:** 손으로 씀');
});

test('appends new section when heading is missing', () => {
  const p = 'Calendar/Days/2026-12-11.md';
  const orig = read(tmp, p);
  const noSec = orig.slice(0, orig.indexOf(SEC));
  write(tmp, p, noSec);
  saveDraft(tmp, weekCtx, weekly, { today: '2026-12-11' });
  const after = read(tmp, p);
  expect(after.startsWith(noSec)).toBe(true);
  const s = extractSection(after, SEC)!;
  expect(s).toContain('- **즐거웠던 순간:** 동생이랑 카페');
  expect(s).toContain('- **이번 주 후회한 말:**');
  expect(s).toContain('- **다음 주 가장 중요한 것:** ABC-123 QA');
});

test('creates Friday note from template keeping empty 업무 line', () => {
  const r = saveDraft(tmp, ctxFor('2026-12-18'), weekly, { today: '2026-12-16' });
  expect(r).toEqual({ ok: true, path: 'Calendar/Days/2026-12-18.md' });
  const md = read(tmp, 'Calendar/Days/2026-12-18.md');
  expect(md).not.toContain('<%*');
  // extractSection 은 trim 하므로 마지막 줄 끝 공백이 사라진다 → 원문에서 정확히 확인
  expect(extractSection(md, '## 업무')).toContain('- [ ]');
  expect(md).toContain('## 업무\n- [ ] \n');
  expect(md).toContain('# 이번 주 돌아보기');
  expect(extractSection(md, SEC)).toContain('- **즐거웠던 순간:** 동생이랑 카페');
});

test('renderDailyFromTemplate picks Friday / other branch from the real template', () => {
  const t = read(V, 'Kit/Templates/dailynote.md');
  const fri = renderDailyFromTemplate(t, '2026-12-18');
  const mon = renderDailyFromTemplate(t, '2026-12-14');
  expect(fri).toContain('# 이번 주 돌아보기');
  expect(fri).toContain('- **다음 주 가장 중요한 것:**');
  expect(fri).not.toContain('# 오늘 한 줄');
  expect(mon).toContain('# 오늘 한 줄');
  expect(mon).not.toContain('# 이번 주 돌아보기');
  for (const s of [fri, mon]) {
    expect(s).not.toContain('<%');
    expect(s).not.toContain('tR');
    expect(s).toContain('## 업무\n- [ ] \n');
    expect(s.startsWith(t.slice(0, t.indexOf('<%*')))).toBe(true);
  }
});

test('document draft writes frontmatter up', () => {
  const ctx = buildContext(V, parsePeriod('11월', '2026-12-13', B), '2026-12-13', B);
  const r = saveDraft(tmp, ctx, { kind: 'document', markdown: '# 11월\n- 좋았다\n', areas: ['Fitness', 'Family'] }, { today: '2026-12-13' });
  expect(r).toEqual({ ok: true, path: ctx.targetPath });
  expect(read(tmp, ctx.targetPath)).toBe('---\nup:\n  - "[[♳ Fitness]]"\n  - "[[♳ Family]]"\ncreated: 2026-12-13\nretro: true\n---\n\n# 11월\n- 좋았다\n');
  expect(read(tmp, ctx.targetPath)).not.toContain('Finance');
});

test('document creates missing parent dir and conflicts on existing file', () => {
  const ctx = { ...buildContext(V, parsePeriod('11월', '2026-12-13', B), '2026-12-13', B), targetPath: 'New/Dir/x 회고.md' };
  const d = { kind: 'document' as const, markdown: '본문', areas: ['Fun' as const] };
  expect(saveDraft(tmp, ctx, d, { today: '2026-12-13' }).ok).toBe(true);
  // 에이전트가 만든 문서(retro: true): overwrite 없으면 filled, 있으면 교체
  expect(saveDraft(tmp, ctx, { ...d, markdown: '새 본문' }, { today: '2026-12-13' })).toEqual({ ok: false, reason: 'filled', fields: [ctx.targetPath] });
  expect(saveDraft(tmp, ctx, { ...d, markdown: '새 본문' }, { today: '2026-12-13', overwrite: true }).ok).toBe(true);
  expect(read(tmp, ctx.targetPath)).toContain('새 본문');
  // 손으로 쓴 노트: overwrite 여도 그대로
  write(tmp, ctx.targetPath, '손으로 쓴 것');
  expect(saveDraft(tmp, ctx, d, { today: '2026-12-13' })).toEqual({ ok: false, reason: 'handwritten', fields: [ctx.targetPath] });
  expect(saveDraft(tmp, ctx, d, { today: '2026-12-13', overwrite: true })).toEqual({ ok: false, reason: 'handwritten', fields: [ctx.targetPath] });
  expect(read(tmp, ctx.targetPath)).toBe('손으로 쓴 것');
});

test('C1 document never writes FORTY_PATH, even with overwrite or a retro marker', () => {
  const ctx = { ...buildContext(V, parsePeriod('11월', '2026-12-13', B), '2026-12-13', B), targetPath: FORTY_PATH };
  const d = { kind: 'document' as const, markdown: '덮어쓰기', areas: [] };
  const filled = readFileSync(join(import.meta.dirname, 'fixtures/forty-filled.md'), 'utf8');
  for (const content of [filled, filled.replace('---\ndate:', '---\nretro: true\ndate:')]) {
    write(tmp, FORTY_PATH, content);
    for (const overwrite of [false, true]) {
      expect(saveDraft(tmp, ctx, d, { today: '2026-12-13', overwrite })).toEqual({ ok: false, reason: 'handwritten', fields: [FORTY_PATH] });
      expect(read(tmp, FORTY_PATH)).toBe(content);
    }
  }
  rmSync(join(tmp, FORTY_PATH));
  expect(saveDraft(tmp, ctx, d, { today: '2026-12-13', overwrite: true })).toEqual({ ok: false, reason: 'handwritten', fields: [FORTY_PATH] });
  expect(existsSync(join(tmp, FORTY_PATH))).toBe(false);
});

const lifeCtx = () => buildContext(V, parsePeriod('인생', '2026-12-13', B), '2026-12-13', B);

test('forty fills only empty lines and drops question callout', () => {
  const orig = read(tmp, FORTY_PATH);
  const r = saveDraft(tmp, lifeCtx(), { kind: 'forty', sections: [
    { heading: '## [[♳ Fitness]]', body: '- 감사한 것: 수영을 다시 시작한 것.\n- 배운 것: 꾸준함.' },
    { heading: '# 30대에 내린 선택 중', body: '- 가장 잘한 선택: 이직.' },
  ] }, { today: '2026-12-13' });
  expect(r).toEqual({ ok: true, path: FORTY_PATH });
  const md = read(tmp, FORTY_PATH);
  const fit = ownSectionBody(md, '## [[♳ Fitness]]')!;
  expect(fit).toBe('> 잠자는 것: [[아침 기상 루틴]] · 진행 중: [[주말 등산]]\n- 감사한 것: 수영을 다시 시작한 것.\n- 배운 것: 꾸준함.');
  expect(ownSectionBody(md, '# 30대에 내린 선택 중')).toBe('- 가장 잘한 선택: 이직.');
  expect(md).not.toContain('> [!question]');
  expect(ownSectionBody(md, '## [[♳ Family]]')).toBe(ownSectionBody(orig, '## [[♳ Family]]'));
  expect(ownSectionBody(md, '## [[♳ Friends]]')).toBe(ownSectionBody(orig, '## [[♳ Friends]]'));
  expect(md).toContain('> [!tip] 쓰는 법');
  // 바뀐 두 섹션 바깥은 그대로
  expect(md.slice(0, md.indexOf('## [[♳ Fitness]]'))).toBe(orig.slice(0, orig.indexOf('## [[♳ Fitness]]')));
  expect(md.slice(md.indexOf('# 50살의 나'))).toBe(orig.slice(orig.indexOf('# 50살의 나')));
});

test('forty keeps non-empty lines in a section (50살 quote)', () => {
  saveDraft(tmp, lifeCtx(), { kind: 'forty', sections: [{ heading: '# 50살의 나 (미래 노트)', body: '- Family: 가족과 캠핑.' }] }, { today: '2026-12-13' });
  const b = ownSectionBody(read(tmp, FORTY_PATH), '# 50살의 나 (미래 노트)')!;
  expect(b).toContain('2037년 3월 14일');
  expect(b).toContain('- Family: 가족과 캠핑.\n> 예) Figurehead:');
  expect(b).not.toContain('- Fitness: \n');
});

test('forty returns filled for a section without empty lines, writes nothing', () => {
  const orig = read(tmp, FORTY_PATH);
  const r = saveDraft(tmp, lifeCtx(), { kind: 'forty', sections: [
    { heading: '## [[♳ Fitness]]', body: '- 감사한 것: x' },
    { heading: '## [[♳ Family]]', body: '- 감사한 것: y' },
  ] }, { today: '2026-12-13' });
  expect(r).toEqual({ ok: false, reason: 'filled', fields: ['## [[♳ Family]]'] });
  expect(read(tmp, FORTY_PATH)).toBe(orig);
});

test('forty removes tip when last empty section filled', () => {
  const ctx = lifeCtx();
  const draft: FortyDraft = { kind: 'forty', sections: ctx.emptySections!.map(h => ({ heading: h, body: `- 채움: ${h}` })) };
  expect(saveDraft(tmp, ctx, draft, { today: '2026-12-13' }).ok).toBe(true);
  const md = read(tmp, FORTY_PATH);
  expect(md).not.toContain('[!tip] 쓰는 법');
  expect(md).not.toContain('`[!question]` 콜아웃은');
  expect(emptyOwnSections(md)).toEqual([]);
  expect(md.startsWith('---\ndate: 2027-03-14\nup:\n  - "[[Home]]"\n---\n# 마흔, 지금 여기\n')).toBe(true);
});

test('never writes into fixtures', () => expect(existsSync(join(V, 'Calendar/Days/2026-12-18.md'))).toBe(false));

// ── fix round 1 ──
test('weekly returns unmatched and leaves file byte-identical when no label fits', () => {
  const p = 'Calendar/Days/2026-12-11.md';
  const orig = read(tmp, p).replace(/- \*\*[^*]+:\*\* \n/g, '- 다른 형식 줄\n');
  write(tmp, p, orig);
  expect(saveDraft(tmp, weekCtx, weekly, { today: '2026-12-11' })).toEqual({ ok: false, reason: 'unmatched', fields: ['done', 'joy', 'nextFocus'] });
  expect(read(tmp, p)).toBe(orig);
});

test('document never writes non-area values into up', () => {
  const ctx = buildContext(V, parsePeriod('11월', '2026-12-13', B), '2026-12-13', B);
  saveDraft(tmp, ctx, { kind: 'document', markdown: 'x', areas: ['Finance', 'Fitness'] as unknown as Area[] }, { today: '2026-12-13' });
  const md = read(tmp, ctx.targetPath);
  expect(md).not.toContain('Finance');
  expect(md.startsWith('---\nup:\n  - "[[♳ Fitness]]"\ncreated: 2026-12-13\nretro: true\n---\n')).toBe(true);
});

test('forty: empty label with hand-written children counts as filled and is never removed', () => {
  for (const child of ['\t- 손글씨 자식', '  손 이어쓰기']) {
    const orig = read(V, FORTY_PATH).replace('## [[♳ Fitness]]\n> 잠자는 것: [[아침 기상 루틴]] · 진행 중: [[주말 등산]]\n- 감사한 것: \n',
      `## [[♳ Fitness]]\n> 잠자는 것: [[아침 기상 루틴]] · 진행 중: [[주말 등산]]\n- 감사한 것: \n${child}\n`);
    expect(orig).toContain(child);
    write(tmp, FORTY_PATH, orig);
    const d: FortyDraft = { kind: 'forty', sections: [{ heading: '## [[♳ Fitness]]', body: '- 아쉬운 것: AI' }] };
    expect(saveDraft(tmp, lifeCtx(), d, { today: '2026-12-13' })).toEqual({ ok: false, reason: 'filled', fields: ['## [[♳ Fitness]]'] });
    expect(read(tmp, FORTY_PATH)).toBe(orig);
    expect(saveDraft(tmp, lifeCtx(), d, { today: '2026-12-13', overwrite: true }).ok).toBe(true);
    const b = ownSectionBody(read(tmp, FORTY_PATH), '## [[♳ Fitness]]')!;
    expect(b).toContain(`- 감사한 것: \n${child}`);
    expect(b).toContain('- 아쉬운 것: AI');
    expect(b).not.toContain('- 배운 것: \n');
  }
});

test('forty: blank body leaves section untouched', () => {
  const orig = read(tmp, FORTY_PATH);
  const r = saveDraft(tmp, lifeCtx(), { kind: 'forty', sections: [
    { heading: '## [[♳ Fitness]]', body: '  \n ' },
    { heading: '## [[♳ Fun]]', body: '- 감사한 것: 책' },
  ] }, { today: '2026-12-13' });
  expect(r.ok).toBe(true);
  const md = read(tmp, FORTY_PATH);
  expect(ownSectionBody(md, '## [[♳ Fitness]]')).toBe(ownSectionBody(orig, '## [[♳ Fitness]]'));
  expect(ownSectionBody(md, '## [[♳ Fun]]')).toContain('- 감사한 것: 책');
});

test('forty: duplicated heading — last one wins, written once', () => {
  saveDraft(tmp, lifeCtx(), { kind: 'forty', sections: [
    { heading: '## [[♳ Fun]]', body: '- 첫 번째' },
    { heading: '## [[♳ Fun]]', body: '- 두 번째' },
  ] }, { today: '2026-12-13' });
  const b = ownSectionBody(read(tmp, FORTY_PATH), '## [[♳ Fun]]')!;
  expect(b).toBe('> 진행 중: [[필름 사진 찍기]]\n- 두 번째');
});

// ── M4: 볼트 쓰기는 tmp + rename 으로 원자적으로 ──
test('M4 vault writes replace the file atomically (new inode, no tmp left behind)', () => {
  const p = 'Calendar/Days/2026-12-11.md';
  const orig = read(tmp, p);
  const alias = join(tmp, 'hardlink-of-friday.md');
  linkSync(join(tmp, p), alias); // 같은 inode 를 가리키는 다른 이름
  const ino = statSync(join(tmp, p)).ino;
  expect(saveDraft(tmp, weekCtx, weekly, { today: '2026-12-11' }).ok).toBe(true);
  expect(statSync(join(tmp, p)).ino).not.toBe(ino); // 제자리 덮어쓰기가 아니라 교체
  expect(readFileSync(alias, 'utf8')).toBe(orig);
  expect(read(tmp, p)).toContain('동생이랑 카페');
  expect(readdirSync(join(tmp, 'Calendar/Days')).filter(f => f.endsWith('.tmp'))).toEqual([]);
});
