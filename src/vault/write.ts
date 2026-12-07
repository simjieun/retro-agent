import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fortyPath } from './context.js';
import { AREAS, type DocumentDraft, type Draft, type FortyDraft, type RetroContext, type WeeklyDraft } from '../types.js';
import { emptyOwnSections, isChildLine, isEmptySlot, isOpenOwnBody } from './markdown.js';

export type SaveResult =
  | { ok: true; path: string }
  | { ok: false; reason: 'filled'; fields: string[] }
  /** 값이 있는 draft 필드가 노트의 어떤 라벨에도 맞지 않아 아무것도 쓰지 못함. fields 는 draft 키(done/joy/regret/nextFocus). */
  | { ok: false; reason: 'unmatched'; fields: string[] }
  /** 에이전트가 만들지 않은(손으로 쓴) 노트라 overwrite 여도 쓰지 않음. fields 는 [path]. */
  | { ok: false; reason: 'handwritten'; fields: string[] };
interface SaveOpts { overwrite?: boolean; today: string }

const TEMPLATE_PATH = 'Kit/Templates/dailynote.md';
const WEEK_HEADING = '# 이번 주 돌아보기';
const NEW_WEEK_SECTION = `${WEEK_HEADING}
- **끝낸 것:**
- **즐거웠던 순간:**
- **이번 주 후회한 말:**
- **다음 주 가장 중요한 것:**
`;
const HEADING = /^(#{1,6})\s/;
const isFriday = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay() === 5;

/** 항상 디스크에서 새로 읽는다(캐시를 믿지 않는다). */
const readFresh = (abs: string): string | undefined => (existsSync(abs) ? readFileSync(abs, 'utf8') : undefined);
/** 같은 폴더의 임시 파일에 쓰고 rename 한다: 동기화 도구나 Obsidian 이 반쯤 쓴 노트를 보지 않게. */
function writeOut(abs: string, content: string) {
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = join(dirname(abs), `.${basename(abs)}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, content);
    renameSync(tmp, abs);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}
const eolOf = (s: string) => (s.includes('\r\n') ? '\r\n' : '\n');

/** Templater `<%* … %>` 블록을 금요일이면 첫 번째, 아니면 두 번째 `tR +=` 백틱 문자열로 바꾼다. */
export function renderDailyFromTemplate(template: string, date: string): string {
  return template.replace(/<%\*[\s\S]*?%>/, block => {
    const outs = [...block.matchAll(/tR\s*\+=\s*`([\s\S]*?)`/g)].map(m => m[1]);
    return outs[isFriday(date) ? 0 : 1] ?? '';
  });
}

/** 마흔 회고 노트 경로. buildContext 가 ctx.birthday 를 채운다. */
const fortyOf = (ctx: RetroContext): string | undefined => (ctx.birthday ? fortyPath(ctx.birthday) : undefined);

export function saveDraft(vault: string, ctx: RetroContext, draft: Draft, opts: SaveOpts): SaveResult {
  switch (draft.kind) {
    case 'weekly': return saveWeekly(vault, ctx.targetPath, draft, opts);
    case 'document': return saveDocument(vault, ctx.targetPath, draft, opts, fortyOf(ctx));
    case 'forty': return saveForty(vault, ctx.targetPath, draft, opts, fortyOf(ctx));
  }
}

// ── 주간 ──────────────────────────────────────────────

type WeeklyField = { key: keyof Omit<WeeklyDraft, 'kind'>; labels: string[]; lines: (label: string) => string[] | undefined };

function weeklyFields(d: WeeklyDraft): WeeklyField[] {
  const oneLine = (v: string) => v.trim().replace(/\s*\r?\n\s*/g, ' ');
  const simple = (key: WeeklyField['key'], labels: string[], v: string): WeeklyField => ({
    key,
    labels,
    lines: label => (oneLine(v) ? [`- **${label}:** ${oneLine(v)}`] : undefined),
  });
  const doneLines = AREAS.flatMap(a => {
    const items = (d.done[a] ?? []).map(s => oneLine(s)).filter(Boolean);
    return items.length ? [`\t- ${a}: ${items.join(', ')}`] : [];
  });
  return [
    { key: 'done', labels: ['끝낸 것'], lines: label => (doneLines.length ? [`- **${label}:**`, ...doneLines] : undefined) },
    simple('joy', ['즐거웠던 순간'], d.joy),
    simple('regret', ['이번 주 후회한 말'], d.regret),
    simple('nextFocus', ['다음 주 가장 중요한 것', '다음 주 가장 중요한 결과물'], d.nextFocus),
  ];
}

function saveWeekly(vault: string, path: string, d: WeeklyDraft, opts: SaveOpts): SaveResult {
  const abs = join(vault, path);
  let md = readFresh(abs);
  if (md === undefined) {
    const template = readFresh(join(vault, TEMPLATE_PATH));
    if (template === undefined) throw new Error(`데일리 노트 템플릿이 없어요: ${TEMPLATE_PATH}`);
    md = renderDailyFromTemplate(template, basename(path, '.md'));
  }
  const eol = eolOf(md);
  if (!md.split(eol).some(l => l.trimEnd() === WEEK_HEADING)) {
    const sep = md === '' ? '' : md.endsWith(eol + eol) ? '' : md.endsWith(eol) ? eol : eol + eol;
    md = md + sep + NEW_WEEK_SECTION.replace(/\n/g, eol);
  }

  const lines = md.split(eol);
  const start = lines.findIndex(l => l.trimEnd() === WEEK_HEADING);
  let end = lines.findIndex((l, i) => i > start && (l.match(HEADING)?.[1].length ?? 9) <= 1);
  if (end < 0) end = lines.length;

  // 쓸 라벨 줄 찾기: 노트에 있는 라벨만, 쓸 값이 있는 것만
  type Edit = { at: number; childEnd: number; label: string; out: string[] };
  const edits: Edit[] = [];
  const unmatched: string[] = [];
  for (const f of weeklyFields(d)) {
    if (!f.lines(f.labels[0])) continue; // 빈 값은 쓰지 않는다
    if (!f.labels.some(label => lines.some((l, i) => i > start && i < end && l.startsWith(`- **${label}:**`)))) {
      unmatched.push(f.key);
      continue;
    }
    for (const label of f.labels) {
      const prefix = `- **${label}:**`;
      const at = lines.findIndex((l, i) => i > start && i < end && l.startsWith(prefix));
      if (at < 0) continue;
      const out = f.lines(label);
      if (out) {
        let childEnd = at + 1;
        while (childEnd < end && isChildLine(lines[childEnd])) childEnd++;
        edits.push({ at, childEnd, label, out });
      }
      break;
    }
  }

  // 값이 있는 필드가 하나도 자리를 못 찾으면 초안이 조용히 사라지지 않게 알린다(파일 그대로).
  if (edits.length === 0 && unmatched.length) return { ok: false, reason: 'unmatched', fields: unmatched };

  const filled = edits
    .filter(e => lines[e.at].slice(`- **${e.label}:**`.length).trim() !== '' || e.childEnd > e.at + 1)
    .map(e => e.label);
  if (filled.length && !opts.overwrite) return { ok: false, reason: 'filled', fields: filled };

  for (const e of [...edits].sort((a, b) => b.at - a.at)) lines.splice(e.at, e.childEnd - e.at, ...e.out);
  writeOut(abs, lines.join(eol));
  return { ok: true, path };
}

// ── 문서 ──────────────────────────────────────────────

/** 에이전트가 만든 문서 표시. frontmatter 에 이 줄이 있을 때만 overwrite 를 허용한다. */
const RETRO_MARKER = 'retro: true';
const isAgentCreated = (md: string): boolean => {
  const fm = md.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
  return !!fm && fm.split(/\r?\n/).some(l => l.trim() === RETRO_MARKER);
};

function saveDocument(vault: string, path: string, d: DocumentDraft, opts: SaveOpts, forty: string | undefined): SaveResult {
  // 마흔 회고 노트는 손으로 쓰는 노트다. 문서 저장으로는 어떤 경우에도 쓰지 않는다.
  if (path === forty) return { ok: false, reason: 'handwritten', fields: [path] };
  const abs = join(vault, path);
  const existing = readFresh(abs);
  if (existing !== undefined) {
    if (!isAgentCreated(existing)) return { ok: false, reason: 'handwritten', fields: [path] };
    if (!opts.overwrite) return { ok: false, reason: 'filled', fields: [path] };
  }
  // 경계에서 다시 거른다: AREAS 밖 값(예: 'Finance')은 frontmatter 에 절대 쓰지 않는다.
  const areas = (AREAS as readonly string[]);
  const up = [...new Set(d.areas)].filter(a => areas.includes(a)).map(a => `  - "[[♳ ${a}]]"`);
  const body = d.markdown.endsWith('\n') ? d.markdown : d.markdown + '\n';
  writeOut(abs, ['---', 'up:', ...up, `created: ${opts.today}`, RETRO_MARKER, '---', '', body].join('\n'));
  return { ok: true, path };
}

// ── 마흔 ──────────────────────────────────────────────

/** heading 자기 본문 범위 [from, to) — 다음 제목(수준 무관) 전까지. */
function ownRange(lines: string[], heading: string): [number, number] | undefined {
  const h = lines.findIndex(l => HEADING.test(l) && l.trimEnd() === heading.trimEnd());
  if (h < 0) return undefined;
  let to = lines.findIndex((l, i) => i > h && HEADING.test(l));
  if (to < 0) to = lines.length;
  return [h + 1, to];
}

/** `> [!x]` 로 시작하는 콜아웃 블록(이어지는 `>` 줄 포함)을 지운다. */
function dropCallout(body: string[], marker: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i].trimStart().startsWith(`> ${marker}`)) {
      while (i + 1 < body.length && body[i + 1].trimStart().startsWith('>')) i++;
      continue;
    }
    out.push(body[i]);
  }
  return out;
}

function saveForty(vault: string, path: string, d: FortyDraft, opts: SaveOpts, forty: string | undefined): SaveResult {
  // 마흔 초안은 마흔 회고 노트에만 쓴다. 다른 노트(손으로 쓴 인생 회고 등)를 건드리지 않게.
  if (forty === undefined || path !== forty) throw new Error(`마흔 회고 초안은 마흔 회고 노트에만 저장해요: ${path}`);
  const abs = join(vault, path);
  const md = readFresh(abs);
  if (md === undefined) throw new Error(`마흔 회고 노트가 없어요: ${path}`);
  const eol = eolOf(md);
  let lines = md.split(eol);

  // 같은 제목은 마지막 것이 이긴다, 빈 body 는 건너뛴다(섹션 그대로).
  const byHeading = new Map<string, string>();
  for (const s of d.sections) byHeading.set(s.heading.trimEnd(), s.body);
  const sections = [...byHeading].filter(([, body]) => body.trim() !== '').map(([heading, body]) => ({ heading, body }));

  const missing = sections.filter(s => !ownRange(lines, s.heading)).map(s => s.heading);
  if (missing.length) throw new Error(`마흔 회고 노트에 없는 섹션이에요: ${missing.join(', ')}`);
  const filled = sections
    .filter(s => {
      const [from, to] = ownRange(lines, s.heading)!;
      return !isOpenOwnBody(lines.slice(from, to));
    })
    .map(s => s.heading);
  if (filled.length && !opts.overwrite) return { ok: false, reason: 'filled', fields: filled };

  for (const s of sections) {
    const [from, to] = ownRange(lines, s.heading)!;
    const own = dropCallout(lines.slice(from, to), '[!question]');
    const insert = s.body.trim().split(/\r?\n/);
    // 자식 줄이 달린 템플릿 줄(손글씨)은 overwrite 여도 지우지 않는다.
    const slot = own.map((_, i) => isEmptySlot(own, i));
    const firstSlot = slot.indexOf(true);
    let at = firstSlot < 0 ? -1 : slot.slice(0, firstSlot).filter(x => !x).length;
    const kept = own.filter((_, i) => !slot[i]);
    if (at < 0) {
      // overwrite 로 빈 줄이 없는 섹션을 받은 경우: 손글씨는 지우지 않고 본문 끝에 덧붙인다.
      at = kept.length;
      while (at > 0 && kept[at - 1].trim() === '') at--;
    }
    kept.splice(at, 0, ...insert);
    lines = [...lines.slice(0, from), ...kept, ...lines.slice(to)];
  }

  if (emptyOwnSections(lines.join('\n')).length === 0) {
    const t = lines.findIndex(l => l.trimEnd() === '> [!tip] 쓰는 법');
    if (t >= 0) {
      let e = t + 1;
      while (e < lines.length && lines[e].startsWith('>')) e++;
      if (e < lines.length && lines[e].trim() === '') e++;
      lines.splice(t, e - t);
    }
  }
  writeOut(abs, lines.join(eol));
  return { ok: true, path };
}

