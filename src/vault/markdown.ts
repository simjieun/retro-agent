const HEADING = /^(#{1,6})\s/;

/** heading('# 제목' 처럼 # 포함) 아래 본문. 같은 수준 이상(# 개수 ≤) 제목 전까지. */
export function extractSection(md: string, heading: string): string | undefined {
  const level = heading.match(HEADING)?.[1].length;
  if (!level) return undefined;
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex(l => l.trimEnd() === heading.trimEnd());
  if (start < 0) return undefined;
  const body: string[] = [];
  for (const l of lines.slice(start + 1)) {
    const m = l.match(HEADING);
    if (m && m[1].length <= level) break;
    body.push(l);
  }
  return body.join('\n').trim();
}

export function isEmptyTemplateLine(line: string): boolean {
  return /^- (\[ \] )?(\*\*[^*]+:\*\* ?|[^:]+: ?)?\s*$/.test(line);
}

/** 들여쓴 자식(이어쓰기) 줄. */
export const isChildLine = (line: string): boolean => /^\s+\S/.test(line);

/** lines[i] 가 빈 템플릿 줄인데 바로 아래 들여쓴 자식 줄이 달려 있다 = 손으로 쓴 것. */
export const hasHandChild = (lines: string[], i: number): boolean =>
  isEmptyTemplateLine(lines[i]) && i + 1 < lines.length && isChildLine(lines[i + 1]);

/** lines[i] 가 쓸 수 있는 빈 자리(빈 템플릿 줄 + 자식 없음). */
export const isEmptySlot = (lines: string[], i: number): boolean =>
  isEmptyTemplateLine(lines[i]) && !hasHandChild(lines, i);

/** 자기 본문이 "비어 있다" = 쓸 수 있는 빈 자리가 하나 이상, 손글씨 자식 달린 줄은 하나도 없음.
 *  emptyOwnSections(제안)와 write.ts(저장 시 filled 판정)가 이 하나의 정의를 같이 쓴다. */
export function isOpenOwnBody(lines: string[]): boolean {
  return !lines.some((_, i) => hasHandChild(lines, i)) && lines.some((_, i) => isEmptySlot(lines, i));
}

/** '- **label:** value' 의 value. 바로 아래 들여쓴 줄도 포함한다. */
export function labeledValue(section: string, label: string): string | undefined {
  const lines = section.split(/\r?\n/);
  const prefix = `- **${label}:**`;
  const i = lines.findIndex(l => l.startsWith(prefix));
  if (i < 0) return undefined;
  const parts = [lines[i].slice(prefix.length).trim()];
  for (const l of lines.slice(i + 1)) {
    if (!/^\s+\S/.test(l)) break;
    parts.push(l.trim());
  }
  return parts.filter(Boolean).join('\n');
}

interface OwnSection { heading: string; body: string }

function ownSections(md: string): OwnSection[] {
  const out: OwnSection[] = [];
  let cur: { heading: string; lines: string[] } | undefined;
  const flush = () => cur && out.push({ heading: cur.heading, body: cur.lines.join('\n').trim() });
  for (const l of md.split(/\r?\n/)) {
    if (HEADING.test(l)) {
      flush();
      cur = { heading: l.trimEnd(), lines: [] };
    } else cur?.lines.push(l);
  }
  flush();
  return out;
}

/** 제목 줄 바로 아래부터 "어떤 수준이든" 다음 제목 전까지의 본문(자식 제목 본문 제외). */
export function ownSectionBody(md: string, heading: string): string | undefined {
  return ownSections(md).find(s => s.heading === heading.trimEnd())?.body;
}

/** 자기 본문이 isOpenOwnBody 인 섹션의 제목 줄(# 포함 원문). */
export function emptyOwnSections(md: string): string[] {
  return ownSections(md)
    .filter(s => isOpenOwnBody(s.body.split('\n')))
    .map(s => s.heading);
}
